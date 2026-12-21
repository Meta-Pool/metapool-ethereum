import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers"
import { SignerWithAddress } from "@nomiclabs/hardhat-ethers/signers"
import { expect } from "chai"
import { BigNumber, Contract } from "ethers"
import { ethers } from "hardhat"
import { toEthers } from "../lib/utils"
import { deployTest, getValidator } from "./utils"
const { DEPOSIT_CONTRACT_ADDRESS, DEPOSIT_ABI } = require(`../lib/constants/common`)

const provider = ethers.provider

describe("Withdrawal", function () {
  var staking: Contract,
    withdrawal: Contract,
    owner: SignerWithAddress,
    user: SignerWithAddress,
    activator: SignerWithAddress,
    depositContract: Contract = new ethers.Contract(
      DEPOSIT_CONTRACT_ADDRESS,
      DEPOSIT_ABI,
      provider
    ),
    withdrawalCredentials: string

  beforeEach(async () => {
    ;({ owner, withdrawal, user, staking, activator, withdrawalCredentials } = await loadFixture(
      deployTest
    ))
  })

  describe("Epoch", function () {
    const oneWeek = 7 * 24 * 60 * 60

    it("First zero epoch", async () => {
      expect(await withdrawal.getEpoch()).to.eq(0)
    })

    it("Time until next epoch", async () => {
      const startTimestamp = Number(await withdrawal.startTimestamp())
      const currentEpoch = await withdrawal.getEpoch()
      const epochTimeLeft =
        startTimestamp +
        (currentEpoch + 1) * oneWeek -
        (await provider.getBlock("latest")).timestamp
      expect(await withdrawal.getEpochTimeLeft()).to.eq(epochTimeLeft)
    })

    it("Advance epoch", async () => {
      const epochTimeLeft = await withdrawal.getEpochTimeLeft()
      await time.increase(epochTimeLeft)
      expect(await withdrawal.getEpoch()).to.eq(1)
      expect(await withdrawal.getEpochTimeLeft()).to.eq(oneWeek)
    })
  })

  describe("Withdraw", function () {
    it("Revert request withdraw before withdrawalsStartEpoch", async () => {
      const depositAmount = toEthers(32)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(staking.address, depositAmount)
      expect(staking.connect(user).redeem(depositAmount, user.address, user.address))
        .to.be.revertedWithCustomError(withdrawal, "WithdrawalsNotStarted")
        .withArgs(0, 8)
    })

    it("Request withdraw with mpETH/ETH 1:1", async () => {
      await withdrawal.setWithdrawalsStartEpoch(0)
      const mpETHPrice = await staking.convertToAssets(toEthers(1))
      const depositAmount = toEthers(32)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(staking.address, depositAmount)
      await staking.connect(user).redeem(depositAmount, user.address, user.address)
      const ids = await withdrawal.getWithdrawIdsForReceiver(user.address)
      expect(ids.length).to.eq(1)
      const req = await withdrawal.pendingWithdrawsById(ids[0])
      expect(await staking.balanceOf(user.address)).to.eq(0)
      expect(req.amount).to.eq(depositAmount)
      expect(req.receiver).to.eq(user.address)
      expect(req.claimed).to.eq(false)
      expect(await staking.convertToAssets(toEthers(1))).to.eq(mpETHPrice)
    })

    it("Revert complete withdraw before unlock time", async () => {
      await withdrawal.setWithdrawalsStartEpoch(0)
      const depositAmount = toEthers(32)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(staking.address, depositAmount)
      await staking.connect(user).redeem(depositAmount, user.address, user.address)
      await staking
        .connect(activator)
        .pushToBeacon(
          [getValidator(withdrawalCredentials)],
          0,
          0,
          await depositContract.get_deposit_root()
        )
      const [id] = await withdrawal.getWithdrawIdsForReceiver(user.address)
      await expect(withdrawal.completeWithdrawById(id)).to.be.revertedWithCustomError(
        withdrawal,
        "ClaimTooSoon"
      )
    })

    it("Revert complete withdraw before validator disassemble time", async () => {
      await withdrawal.setWithdrawalsStartEpoch(0)
      const depositAmount = toEthers(32)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(staking.address, depositAmount)
      await staking.connect(user).redeem(depositAmount, user.address, user.address)
      await staking
        .connect(activator)
        .pushToBeacon(
          [getValidator(withdrawalCredentials)],
          0,
          0,
          await depositContract.get_deposit_root()
        )
      await time.increase(await withdrawal.getEpochTimeLeft())
      const validatorsDisassembleTime = await withdrawal.validatorsDisassembleTime()
      const epochPlusDisassembleTime =
        (await provider.getBlock("latest")).timestamp + validatorsDisassembleTime
      const [id] = await withdrawal.getWithdrawIdsForReceiver(user.address)
      await expect(withdrawal.completeWithdrawById(id))
        .to.be.revertedWithCustomError(withdrawal, "ClaimTooSoon")
        .withArgs(epochPlusDisassembleTime)
    })

    it("Revert complete withdraw with insufficient balance", async () => {
      await withdrawal.setWithdrawalsStartEpoch(0)
      const depositAmount = toEthers(32)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(staking.address, depositAmount)
      await staking.connect(user).redeem(depositAmount, user.address, user.address)
      await staking
        .connect(activator)
        .pushToBeacon(
          [getValidator(withdrawalCredentials)],
          0,
          0,
          await depositContract.get_deposit_root()
        )
      const validatorsDisassembleTime = await withdrawal.validatorsDisassembleTime()
      await time.increase((await withdrawal.getEpochTimeLeft()).add(validatorsDisassembleTime))
      const [id] = await withdrawal.getWithdrawIdsForReceiver(user.address)
      await expect(withdrawal.completeWithdrawById(id)).to.be.revertedWith(
        "Address: insufficient balance"
      )
    })

    it("Complete withdraw with mpETH/ETH 1:1", async () => {
      const mpETHPrice = await staking.convertToAssets(toEthers(1))
      const totalAssets = await staking.totalAssets()
      await withdrawal.setWithdrawalsStartEpoch(0)
      const depositAmount = toEthers(32)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(staking.address, depositAmount)
      await staking.connect(user).redeem(depositAmount, user.address, user.address)
      await staking
        .connect(activator)
        .pushToBeacon(
          [getValidator(withdrawalCredentials)],
          0,
          0,
          await depositContract.get_deposit_root()
        )
      const validatorsDisassembleTime = await withdrawal.validatorsDisassembleTime()
      await time.increase((await withdrawal.getEpochTimeLeft()).add(validatorsDisassembleTime))
      const [id] = await withdrawal.getWithdrawIdsForReceiver(user.address)
      await owner.sendTransaction({
        to: withdrawal.address,
        value: (await withdrawal.pendingWithdrawsById(id)).amount,
      })
      const before = await provider.getBalance(user.address)
      const tx = await withdrawal.connect(user).completeWithdrawById(id)
      await expect(tx).to.emit(withdrawal, "CompleteWithdrawById").withArgs(id, user.address, depositAmount)
      expect(await provider.getBalance(user.address)).to.eq(before.add(depositAmount))
      expect((await withdrawal.pendingWithdrawsById(id)).claimed).to.eq(true)
      await expect(withdrawal.completeWithdrawById(id)).to.be.revertedWithCustomError(
        withdrawal,
        "RequestAlreadyClaimed"
      )
      expect(await withdrawal.totalPendingWithdraw()).to.eq(0)
      expect(await staking.convertToAssets(toEthers(1))).to.eq(mpETHPrice)
      expect(await staking.totalAssets()).to.eq(totalAssets)
    })

    // TODO: Test request and complete withdraws with estimatedRewardsPerSecond > 0 and < 0

    it("A redemption routed through ERC4626Router no longer strands the user's ETH", async () => {
      // Reproduces the reported bug: redeeming through a router used to record the pending
      // withdrawal under the router's own address, which has no way to call completeWithdraw(),
      // so the user's shares were burned and the ETH became permanently unclaimable.
      const Router = await ethers.getContractFactory("ERC4626Router")
      const router = await Router.deploy()
      await router.deployed()

      await withdrawal.setWithdrawalsStartEpoch(0)
      const depositAmount = toEthers(32)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(router.address, depositAmount)

      await router.connect(user).redeemFromVault(staking.address, user.address, depositAmount, 0)
      expect(await staking.balanceOf(user.address)).to.eq(0)

      // The old per-address path has nothing for either the user or the router: this is the
      // freeze. Both are no-ops/empty rather than one holding the funds.
      await expect(withdrawal.connect(user).completeWithdraw()).to.be.revertedWithCustomError(
        withdrawal,
        "UserDontHavePendingWithdraw"
      )
      expect((await withdrawal.pendingWithdraws(router.address)).amount).to.eq(0)

      // The fix: the request is tracked by id and keyed to the receiver the router passed
      // through (the user), not to the router that called redeem.
      const ids = await withdrawal.getWithdrawIdsForReceiver(user.address)
      expect(ids.length).to.eq(1)
      expect((await withdrawal.pendingWithdrawsById(ids[0])).receiver).to.eq(user.address)

      await staking
        .connect(activator)
        .pushToBeacon(
          [getValidator(withdrawalCredentials)],
          0,
          0,
          await depositContract.get_deposit_root()
        )
      const validatorsDisassembleTime = await withdrawal.validatorsDisassembleTime()
      await time.increase((await withdrawal.getEpochTimeLeft()).add(validatorsDisassembleTime))
      await owner.sendTransaction({ to: withdrawal.address, value: depositAmount })

      const before = await provider.getBalance(user.address)
      await withdrawal.completeWithdrawById(ids[0])
      expect(await provider.getBalance(user.address)).to.eq(before.add(depositAmount))
    })

    it("Two users redeeming through the same router each get their own request", async () => {
      // Reproduces the reported "shared record" problem: under the old scheme every router
      // redemption wrote to the same pendingWithdraws[router] entry, summing amounts and
      // overwriting the receiver with whoever called last.
      const Router = await ethers.getContractFactory("ERC4626Router")
      const router = await Router.deploy()
      await router.deployed()

      await withdrawal.setWithdrawalsStartEpoch(0)
      const aliceAmount = toEthers(10)
      const bobAmount = toEthers(5)
      await staking.connect(user).depositETH(user.address, { value: aliceAmount })
      await staking.connect(owner).depositETH(owner.address, { value: bobAmount })
      await staking.connect(user).approve(router.address, aliceAmount)
      await staking.connect(owner).approve(router.address, bobAmount)

      await router.connect(user).redeemFromVault(staking.address, user.address, aliceAmount, 0)
      await router.connect(owner).redeemFromVault(staking.address, owner.address, bobAmount, 0)

      const aliceIds = await withdrawal.getWithdrawIdsForReceiver(user.address)
      const bobIds = await withdrawal.getWithdrawIdsForReceiver(owner.address)
      expect(aliceIds.length).to.eq(1)
      expect(bobIds.length).to.eq(1)
      expect((await withdrawal.pendingWithdrawsById(aliceIds[0])).amount).to.eq(aliceAmount)
      expect((await withdrawal.pendingWithdrawsById(aliceIds[0])).receiver).to.eq(user.address)
      expect((await withdrawal.pendingWithdrawsById(bobIds[0])).amount).to.eq(bobAmount)
      expect((await withdrawal.pendingWithdrawsById(bobIds[0])).receiver).to.eq(owner.address)
      expect(await withdrawal.totalPendingWithdraw()).to.eq(aliceAmount.add(bobAmount))
    })
  })

  describe("Activate validator with ETH from Withdrawal", async () => {
    it("Revert push with 0 ETH on Withdrawal", async () => {
      await expect(
        staking
          .connect(activator)
          .pushToBeacon(
            [getValidator(withdrawalCredentials)],
            0,
            toEthers(32),
            await depositContract.get_deposit_root()
          )
      ).to.be.revertedWithCustomError(withdrawal, "NotEnoughETHtoStake")
    })

    it("Revert push with pending withdraw gt balance", async () => {
      const depositAmount = toEthers(16)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await staking.connect(user).approve(staking.address, depositAmount)
      await withdrawal.setWithdrawalsStartEpoch(0)
      await staking.connect(user).withdraw(depositAmount, user.address, user.address)
      expect(await withdrawal.totalPendingWithdraw()).to.eq(depositAmount)
      await owner.sendTransaction({
        to: withdrawal.address,
        value: depositAmount,
      })
      await expect(
        staking
          .connect(activator)
          .pushToBeacon(
            [getValidator(withdrawalCredentials)],
            0,
            toEthers(32),
            await depositContract.get_deposit_root()
          )
      ).to.be.revertedWithCustomError(withdrawal, "NotEnoughETHtoStake")
    })

    it("Push remaining ETH. Half staking, half withdrawal", async () => {
      const depositAmount = toEthers(16)
      await staking.connect(user).depositETH(user.address, { value: depositAmount })
      await owner.sendTransaction({
        to: withdrawal.address,
        value: depositAmount,
      })
      expect(await provider.getBalance(withdrawal.address)).eq(depositAmount)
      expect(await provider.getBalance(staking.address)).eq(depositAmount)
      expect(await staking.totalUnderlying()).eq(depositAmount)
      const mpETHPrice = await staking.convertToAssets(toEthers(1))
      await staking
        .connect(activator)
        .pushToBeacon(
          [getValidator(withdrawalCredentials)],
          0,
          depositAmount,
          await depositContract.get_deposit_root()
        )
      expect(await provider.getBalance(withdrawal.address)).eq(0)
      expect(await provider.getBalance(staking.address)).eq(0)
      expect(await staking.totalUnderlying()).eq(depositAmount)
      expect(await staking.convertToAssets(toEthers(1))).to.eq(mpETHPrice)
    })
  })

  describe("Owner functions", async () => {
    describe("Withdrawals start epoch", async () => {
      it("Revert setWithdrawalsStartEpoch from non owner", async () => {
        await expect(withdrawal.connect(user).setWithdrawalsStartEpoch(1)).to.be.revertedWith(
          "Ownable: caller is not the owner"
        )
      })

      it("Revert setWithdrawalsStartEpoch with epoch > 32", async () => {
        await expect(withdrawal.connect(owner).setWithdrawalsStartEpoch(33))
          .to.be.revertedWithCustomError(withdrawal, "InvalidConfig")
          .withArgs(33, 32)
      })

      it("Withdrawals start epoch starts at 8", async () => {
        expect(await withdrawal.withdrawalsStartEpoch()).to.eq(8)
      })

      it("Set withdrawals start epoch to 32", async () => {
        await withdrawal.connect(owner).setWithdrawalsStartEpoch(32)
        expect(await withdrawal.withdrawalsStartEpoch()).to.eq(32)
      })
    })
  })
})
